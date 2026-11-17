import { useNavigate, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { navIcons } from '@/components/CloudIcons';

const TABS = [
  { path: '/chat', label: '问答', Icon: navIcons.ask },
  { path: '/quiz', label: '刷题', Icon: navIcons.quiz },
  { path: '/community', label: '社区', Icon: navIcons.community },
  { path: '/profile', label: '我的', Icon: navIcons.profile },
];

export default function BottomNav() {
  const navigate = useNavigate();
  const location = useLocation();

  return (
      <nav aria-label="主导航" className="fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur border-t border-line flex items-stretch h-[calc(3.5rem+env(safe-area-inset-bottom))] pb-[env(safe-area-inset-bottom)]">
        {TABS.map(({ path, label, Icon }) => {
          const active =
            path === '/quiz'
              ? location.pathname === '/quiz' || location.pathname.startsWith('/practice')
              : path === '/chat'
                ? location.pathname.startsWith('/agent') || location.pathname.startsWith('/chat')
                : location.pathname.startsWith(path);
          return (
            <button
              key={path}
              onClick={() => navigate(path)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex-1 flex flex-col items-center justify-center gap-0.5 transition-colors',
                active
                  ? 'text-primary-500 bg-primary-50 rounded-2xl mx-1 my-1.5'
                  : 'text-ink/40 hover:text-ink/60'
              )}
            >
              <Icon className="w-5 h-5" />
              <span className="text-xs leading-none">{label}</span>
            </button>
          );
        })}
      </nav>
  );
}
