import { cn } from '@/lib/utils';
import type { SVGProps } from 'react';

const base = 'inline-block shrink-0';

function Icon({ className, children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn(base, className)}
      {...props}
    >
      {children}
    </svg>
  );
}

/* ---------- 底部导航图标 ---------- */
export function NavHomeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M3 9.5 12 4l9 5.5" />
      <path d="M19 10v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9" />
      <path d="M10 20v-5h4v5" />
    </Icon>
  );
}

export function NavQuizIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M8 6h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" />
      <path d="M9 12h6" />
      <path d="M9 16h4" />
      <path d="M15.5 3.5 17 5l3-3" />
    </Icon>
  );
}

export function NavAskIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M19 11a6 6 0 0 1-6 6H7.5a.5.5 0 0 0-.5.5v0c0 .5.3.9.7 1.1a7 7 0 0 0 3.3.9H13a6 6 0 0 0 6-6v-2.5" />
      <circle cx="16" cy="7" r="3" />
    </Icon>
  );
}

export function NavGrowthIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M3 20h18" />
      <path d="M6 16l4-4 3 3 5-7" />
      <circle cx="18" cy="5" r="2" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function NavProfileIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c0-4 4-6 8-6s8 2 8 6" />
    </Icon>
  );
}

/** 错题本导航图标：剪贴板 + 红叉 */
export function NavMistakeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <rect x="5" y="3.5" width="14" height="17" rx="2.5" />
      <path d="M9 3.5v2h6v-2" />
      <path d="M9.2 10.8l5.6 5.6M14.8 10.8l-5.6 5.6" />
    </Icon>
  );
}

/** 社区导航图标：多人 / 群组 */
export function NavCommunityIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5" />
      <path d="M16 5.5a3.5 3.5 0 0 1 0 6.5" />
      <path d="M18.5 14.5c1.8.8 2.5 2.2 2.5 4" />
    </Icon>
  );
}

/* ---------- 学科图标 ---------- */
export function SubjectRegulationIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M12 3v18" />
      <circle cx="12" cy="9" r="6" />
      <path d="M9 12h6" />
    </Icon>
  );
}

export function SubjectMeteorologyIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M17 10a4 4 0 0 1 0 8H7a4 4 0 0 1 0-8" />
      <path d="M17 10a4 4 0 0 0-4-4 5 5 0 0 0-9 2.5" />
      <circle cx="18" cy="6" r="2" fill="#FFD966" stroke="#FFB300" />
    </Icon>
  );
}

export function SubjectNavigationIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v10" />
      <path d="M7 12h10" />
      <path d="m14 9-2-2-2 2" />
    </Icon>
  );
}

export function SubjectPrinciplesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M4 14c0-3 3.5-6 8-6s8 3 8 6" />
      <path d="M4 14h16" />
      <path d="M12 8V4" />
      <path d="M8 5h8" />
    </Icon>
  );
}

export function SubjectSystemsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 5V2" />
      <path d="M12 22v-3" />
      <path d="M5 12H2" />
      <path d="M22 12h-3" />
      <path d="M6.3 6.3 4.2 4.2" />
      <path d="M19.8 19.8-2.1-2.1" />
      <path d="M6.3 17.7 4.2 19.8" />
      <path d="M19.8 4.2 17.7 6.3" />
    </Icon>
  );
}

export function SubjectEnglishIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M4 5h11" />
      <path d="M9.5 5v14" />
      <path d="M4 19h7" />
      <path d="M17 5v7h4" />
      <path d="M17 19h.01" />
    </Icon>
  );
}

export function SubjectPhraseologyIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M4 10v4" />
      <path d="M20 10v4" />
      <path d="M6 8h12a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2z" />
      <path d="M12 16v3" />
      <path d="M8 19h8" />
    </Icon>
  );
}

export function SubjectOverviewIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M12 3l9 5v8l-9 5-9-5V8z" />
      <path d="M12 12l9-5" />
      <path d="M12 12V3" />
      <path d="M12 12 3 7" />
    </Icon>
  );
}

/* ---------- 成就勋章图标 ---------- */
export function MedalStreakIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M8.5 14.5c-2-3-1.5-6 1.5-8s6-1.5 7.5 1" />
      <path d="M15.5 16c2-2 2.5-4.5.5-7" />
      <path d="M10 21l2-3 2 3" />
    </Icon>
  );
}

export function MedalWeekIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4" />
      <path d="M8 3v4" />
      <path d="M3 10h18" />
      <path d="M8 15h.01" />
      <path d="M12 15h.01" />
    </Icon>
  );
}

export function MedalTrophyIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Icon {...props}>
      <path d="M7 5h10v6a5 5 0 0 1-10 0V5z" />
      <path d="M7 7H5a2 2 0 0 0 2 2" />
      <path d="M17 7h2a2 2 0 0 1-2 2" />
      <path d="M12 16v4" />
      <path d="M9 20h6" />
    </Icon>
  );
}

/* ---------- 便捷映射 ---------- */
export const navIcons = {
  home: NavHomeIcon,
  quiz: NavQuizIcon,
  ask: NavAskIcon,
  growth: NavGrowthIcon,
  profile: NavProfileIcon,
  mistake: NavMistakeIcon,
  community: NavCommunityIcon,
};

export const subjectIcons = {
  regulation: SubjectRegulationIcon,
  meteorology: SubjectMeteorologyIcon,
  navigation: SubjectNavigationIcon,
  principles: SubjectPrinciplesIcon,
  systems: SubjectSystemsIcon,
  english: SubjectEnglishIcon,
  phraseology: SubjectPhraseologyIcon,
  overview: SubjectOverviewIcon,
};

export const medalIcons = {
  streak: MedalStreakIcon,
  week: MedalWeekIcon,
  trophy: MedalTrophyIcon,
};
